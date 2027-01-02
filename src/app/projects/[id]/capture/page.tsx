'use client'

// Site Capture: a single-purpose, camera-first page for someone on site to
// take a photo and immediately file it against the right place, without
// having to navigate the full desktop app on a phone. Four destinations:
//   - ITP Evidence: photo attaches to a specific ITP line item/activity,
//     same as the existing desktop evidence upload (itp_activity_evidence).
//   - Notice: attaches to an existing open notice, or raises a new one on
//     the spot (notice_evidence).
//   - Resourcing Docket: a photo of a delivery docket, invoice, or similar -
//     tags an EXISTING materials or plant line already logged for today
//     (site_captures.daily_material_id / daily_plant_id), so it shows up
//     wherever that cost record already does (Variation/CE linking, cost
//     reports). Can ALSO be tagged as ITP evidence in the same step, since
//     one docket often proves both the delivery and a conformance point.
//     Deliberately can't CREATE a new materials/plant line from here: the
//     Resourcing page replaces the whole day's rows on save, so a row
//     inserted here could be silently wiped (or orphaned from its photo)
//     the next time someone saves from the desktop Resourcing page. Log
//     the line there first, then come back and attach the photo.
//   - Other: anything else worth a timestamped record against the day
//     (site_captures with no resourcing/ITP tag).
//
// After a successful upload, the page resets straight back to "take a
// photo" so repeated use on site is fast.

import { useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { PageShell, PageHeader, Card, Button, Select, Textarea, Alert, colors } from '@/components/ui'
import { queueFailedUpload, flushQueuedUploads, pendingUploadCount } from '@/lib/offlineCaptureQueue'

const NOTICE_TYPES = [
  { value: 'RFI', label: 'RFI - Request for Information' },
  { value: 'EWN', label: 'EWN - Early Warning Notice' },
  { value: 'NCR', label: 'NCR - Non-Conformance Report' },
  { value: 'DCR', label: 'DCR - Design Change Request' },
  { value: 'DCN', label: 'DCN - Design Change Notice' },
  { value: 'UPC', label: 'UPC - Unforeseen Physical Condition' },
  { value: 'CE', label: 'CE - Compensation Event' },
  { value: 'Custom', label: 'Custom' },
]

type Destination = '' | 'itp' | 'notice' | 'resourcing' | 'other'
type ResourcingKind = '' | 'material' | 'plant'

interface Option { id: string; label: string }

function todayIso() {
  return new Date().toISOString().split('T')[0]
}

export default function CapturePage() {
  const params = useParams()
  const projectId = params.id as string
  const supabase = createClient()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState('')
  const [destination, setDestination] = useState<Destination>('')
  const [caption, setCaption] = useState('')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')

  // Always resolved once a photo's destination needs it - every capture is
  // day-scoped via today's pre-start.
  const [prestartChecked, setPrestartChecked] = useState(false)
  const [todaysPrestartId, setTodaysPrestartId] = useState<string | null>(null)

  // ITP evidence (also used as the optional second tag from 'resourcing')
  const [itps, setItps] = useState<Option[]>([])
  const [itpsLoaded, setItpsLoaded] = useState(false)
  const [selectedItpId, setSelectedItpId] = useState('')
  const [activities, setActivities] = useState<Option[]>([])
  const [selectedActivityId, setSelectedActivityId] = useState('')
  const [alsoTagItp, setAlsoTagItp] = useState(false)

  // Notice destination
  const [openNotices, setOpenNotices] = useState<Option[]>([])
  const [noticesLoaded, setNoticesLoaded] = useState(false)
  const [selectedNoticeId, setSelectedNoticeId] = useState('')
  const [raisingNewNotice, setRaisingNewNotice] = useState(false)
  const [newNoticeType, setNewNoticeType] = useState('NCR')
  const [newNoticeTitle, setNewNoticeTitle] = useState('')

  // Resourcing Docket destination
  const [todaysAllocationId, setTodaysAllocationId] = useState<string | null>(null)
  const [resourcingKind, setResourcingKind] = useState<ResourcingKind>('')
  const [materialLines, setMaterialLines] = useState<Option[]>([])
  const [plantLines, setPlantLines] = useState<Option[]>([])
  const [selectedResourcingId, setSelectedResourcingId] = useState('')

  const [pendingCount, setPendingCount] = useState(0)

  async function refreshPendingCount() {
    setPendingCount(await pendingUploadCount())
  }

  async function tryFlushQueue() {
    const { remaining } = await flushQueuedUploads(supabase)
    setPendingCount(remaining)
  }

  useEffect(() => {
    refreshPendingCount()
    tryFlushQueue()
    window.addEventListener('online', tryFlushQueue)
    return () => window.removeEventListener('online', tryFlushQueue)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function resetForNextCapture() {
    setPhotoFile(null)
    setPhotoPreviewUrl('')
    setDestination('')
    setCaption('')
    setSelectedItpId('')
    setActivities([])
    setSelectedActivityId('')
    setAlsoTagItp(false)
    setSelectedNoticeId('')
    setRaisingNewNotice(false)
    setNewNoticeTitle('')
    setResourcingKind('')
    setSelectedResourcingId('')
    setError('')
  }

  function onPhotoChosen(file: File | null) {
    if (!file) return
    setPhotoFile(file)
    setPhotoPreviewUrl(URL.createObjectURL(file))
    setDestination('')
    setSuccessMessage('')
    setError('')
  }

  async function ensureTodaysPrestart() {
    if (prestartChecked) return
    const { data: prestart } = await supabase
      .from('prestarts')
      .select('id')
      .eq('project_id', projectId)
      .eq('date', todayIso())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    setTodaysPrestartId(prestart?.id ?? null)
    setPrestartChecked(true)
  }

  async function loadItps() {
    if (itpsLoaded) return
    const { data } = await supabase.from('itps').select('id, itp_number, title').eq('project_id', projectId)
    setItps((data ?? []).map((i: any) => ({ id: i.id, label: `${i.itp_number} - ${i.title}` })))
    setItpsLoaded(true)
  }

  async function onSelectDestination(dest: Destination) {
    setDestination(dest)
    setError('')
    await ensureTodaysPrestart()
    if (dest === 'itp') await loadItps()
    if (dest === 'notice' && !noticesLoaded) {
      const { data } = await supabase.from('notices').select('id, notice_number, type, title').eq('project_id', projectId).neq('status', 'closed').order('raised_at', { ascending: false })
      setOpenNotices((data ?? []).map((n: any) => ({ id: n.id, label: `${n.notice_number} (${n.type}) - ${n.title}` })))
      setNoticesLoaded(true)
    }
    if (dest === 'resourcing') {
      const { data: allocation } = await supabase.from('daily_allocations').select('id').eq('project_id', projectId).eq('date', todayIso()).maybeSingle()
      setTodaysAllocationId(allocation?.id ?? null)
    }
  }

  async function onSelectItp(itpId: string) {
    setSelectedItpId(itpId)
    setSelectedActivityId('')
    if (!itpId) { setActivities([]); return }
    const { data } = await supabase.from('itp_activities').select('id, activity_number, description').eq('itp_id', itpId).order('sort_order')
    setActivities((data ?? []).map((a: any) => ({ id: a.id, label: `${a.activity_number} - ${a.description}` })))
  }

  async function onSelectResourcingKind(kind: ResourcingKind) {
    setResourcingKind(kind)
    setSelectedResourcingId('')
    if (!todaysAllocationId) return
    if (kind === 'material' && materialLines.length === 0) {
      const { data } = await supabase.from('daily_materials').select('id, material_name').eq('allocation_id', todaysAllocationId)
      setMaterialLines((data ?? []).map((m: any) => ({ id: m.id, label: m.material_name })))
    }
    if (kind === 'plant' && plantLines.length === 0) {
      const { data } = await supabase.from('daily_plant').select('id, description').eq('allocation_id', todaysAllocationId)
      setPlantLines((data ?? []).map((p: any) => ({ id: p.id, label: p.description })))
    }
  }

  async function uploadToStorage(path: string): Promise<{ ok: true } | { ok: false }> {
    const { error: upErr } = await supabase.storage.from('evidence').upload(path, photoFile as File)
    return upErr ? { ok: false } : { ok: true }
  }

  async function handleSubmit() {
    if (!photoFile) return
    setError('')
    const { data: userData } = await supabase.auth.getUser()
    const user = userData?.user

    if (destination === 'itp') {
      if (!selectedActivityId) { setError('Pick an ITP and a line item first.'); return }
      setUploading(true)
      const path = `${selectedActivityId}/${Date.now()}-${photoFile.name}`
      const result = await uploadToStorage(path)
      if (!result.ok) {
        await queueFailedUpload({ kind: 'itp', activityId: selectedActivityId, fileName: photoFile.name, caption, file: photoFile })
        await refreshPendingCount()
        setUploading(false)
        setSuccessMessage("No signal - saved on this phone and will upload automatically once you're back in range.")
        resetForNextCapture()
        return
      }
      const { data: inserted, error: insErr } = await supabase.from('itp_activity_evidence')
        .insert({ itp_activity_id: selectedActivityId, file_name: photoFile.name, storage_path: path, uploaded_by: user?.id ?? null })
        .select('id').single()
      if (insErr) { setError(insErr.message); setUploading(false); return }
      if (caption && inserted) await supabase.from('itp_activity_evidence').update({ caption }).eq('id', inserted.id)
      setUploading(false)
      setSuccessMessage('Saved against the ITP line item.')
      resetForNextCapture()
      return
    }

    if (destination === 'notice') {
      setUploading(true)
      let noticeId = selectedNoticeId
      if (raisingNewNotice) {
        if (!newNoticeTitle.trim()) { setError('Give the new notice a short title.'); setUploading(false); return }
        const { data: noticeNumber, error: numError } = await supabase.rpc('next_notice_number', { p_project_id: projectId, p_type: newNoticeType })
        if (numError) { setError(numError.message); setUploading(false); return }
        const { data: notice, error: insError } = await supabase.from('notices').insert({
          project_id: projectId, type: newNoticeType, notice_number: noticeNumber, title: newNoticeTitle,
          status: 'open', raised_by: user?.id ?? null, raised_by_email: user?.email ?? null,
        }).select('id').single()
        if (insError) { setError(insError.message); setUploading(false); return }
        noticeId = notice.id
      }
      if (!noticeId) { setError('Pick an existing notice or raise a new one.'); setUploading(false); return }
      const path = `notices/${noticeId}/${Date.now()}-${photoFile.name}`
      const result = await uploadToStorage(path)
      if (!result.ok) {
        await queueFailedUpload({ kind: 'notice', noticeId, fileName: photoFile.name, caption, file: photoFile })
        await refreshPendingCount()
        setUploading(false)
        setSuccessMessage("No signal - saved on this phone and will upload automatically once you're back in range.")
        resetForNextCapture()
        return
      }
      const { data: pub } = supabase.storage.from('evidence').getPublicUrl(path)
      const { data: inserted, error: insErr } = await supabase.from('notice_evidence')
        .insert({ notice_id: noticeId, file_name: photoFile.name, file_url: pub.publicUrl, uploaded_by: user?.id ?? null })
        .select('id').single()
      if (insErr) { setError(insErr.message); setUploading(false); return }
      if (caption && inserted) await supabase.from('notice_evidence').update({ caption }).eq('id', inserted.id)
      setUploading(false)
      setSuccessMessage(raisingNewNotice ? 'New notice raised and photo attached.' : 'Saved against the notice.')
      resetForNextCapture()
      return
    }

    if (destination === 'resourcing' || destination === 'other') {
      if (!todaysPrestartId) { setError('No pre-start logged for today yet - create one first, then come back and attach this photo.'); return }
      if (destination === 'resourcing' && resourcingKind && !selectedResourcingId) { setError('Pick which materials or plant line this belongs to.'); return }
      if (destination === 'resourcing' && alsoTagItp && !selectedActivityId) { setError('Pick the ITP line item this also evidences, or turn that off.'); return }
      setUploading(true)
      const path = `prestart/${todaysPrestartId}/${Date.now()}-${photoFile.name}`
      const result = await uploadToStorage(path)
      if (!result.ok) {
        await queueFailedUpload({
          kind: 'site', prestartId: todaysPrestartId,
          dailyMaterialId: destination === 'resourcing' && resourcingKind === 'material' ? selectedResourcingId : null,
          dailyPlantId: destination === 'resourcing' && resourcingKind === 'plant' ? selectedResourcingId : null,
          itpActivityId: destination === 'resourcing' && alsoTagItp ? selectedActivityId : null,
          fileName: photoFile.name, caption, file: photoFile,
        })
        await refreshPendingCount()
        setUploading(false)
        setSuccessMessage("No signal - saved on this phone and will upload automatically once you're back in range.")
        resetForNextCapture()
        return
      }
      const { error: insErr } = await supabase.from('site_captures').insert({
        prestart_id: todaysPrestartId,
        daily_material_id: destination === 'resourcing' && resourcingKind === 'material' ? selectedResourcingId : null,
        daily_plant_id: destination === 'resourcing' && resourcingKind === 'plant' ? selectedResourcingId : null,
        itp_activity_id: destination === 'resourcing' && alsoTagItp ? selectedActivityId : null,
        file_name: photoFile.name,
        storage_path: path,
        caption: caption || null,
        uploaded_by: user?.id ?? null,
      })
      if (insErr) { setError(insErr.message); setUploading(false); return }
      setUploading(false)
      setSuccessMessage(destination === 'resourcing' ? 'Saved against the Resourcing line.' : "Saved against today's pre-start.")
      resetForNextCapture()
      return
    }
  }

  const destinationButtonStyle = (): React.CSSProperties => ({
    padding: '18px 12px',
    borderRadius: 12,
    border: `2px solid ${colors.border}`,
    background: colors.surface,
    fontSize: 14,
    fontWeight: 600,
    color: colors.textPrimary,
    cursor: 'pointer',
    textAlign: 'center',
  })

  return (
    <PageShell projectId={projectId} activeSection="capture">
      <PageHeader title="Site Capture" subtitle="Take a photo and file it straight away" />

      <div style={{ padding: '20px 16px', maxWidth: 520, margin: '0 auto' }}>
        {pendingCount > 0 && (
          <div style={{ marginBottom: 14 }}>
            <Alert variant="warning">{pendingCount} photo{pendingCount === 1 ? '' : 's'} waiting to upload once you're back in range.</Alert>
          </div>
        )}
        {error && <div style={{ marginBottom: 14 }}><Alert variant="error">{error}</Alert></div>}
        {successMessage && <div style={{ marginBottom: 14 }}><Alert variant="success">{successMessage}</Alert></div>}

        {!photoFile ? (
          <Card>
            <div style={{ padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: 'none' }}
                onChange={e => onPhotoChosen(e.target.files?.[0] ?? null)}
              />
              <Button onClick={() => fileInputRef.current?.click()} size="lg" fullWidth>
                Take Photo
              </Button>
              <span style={{ fontSize: 13, color: colors.textMuted, textAlign: 'center' }}>
                ITP evidence, concrete test photos, delivery dockets/invoices, or anything else worth a record on site.
              </span>
            </div>
          </Card>
        ) : (
          <Card>
            <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <img src={photoPreviewUrl} alt="Captured" style={{ width: '100%', borderRadius: 8, maxHeight: 280, objectFit: 'cover' }} />

              {!destination && (
                <>
                  <span style={{ fontSize: 14, fontWeight: 600, color: colors.textPrimary }}>What's this for?</span>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <button style={destinationButtonStyle()} onClick={() => onSelectDestination('itp')}>ITP Evidence</button>
                    <button style={destinationButtonStyle()} onClick={() => onSelectDestination('notice')}>Notice</button>
                    <button style={destinationButtonStyle()} onClick={() => onSelectDestination('resourcing')}>Resourcing Docket</button>
                    <button style={destinationButtonStyle()} onClick={() => onSelectDestination('other')}>Other Site Photo</button>
                  </div>
                  <Button variant="secondary" onClick={resetForNextCapture}>Retake Photo</Button>
                </>
              )}

              {destination === 'itp' && (
                <>
                  <Select label="ITP" value={selectedItpId} onChange={onSelectItp} options={[{ value: '', label: 'Select an ITP...' }, ...itps.map(i => ({ value: i.id, label: i.label }))]} />
                  {selectedItpId && (
                    <Select label="Line Item / Activity" value={selectedActivityId} onChange={setSelectedActivityId} options={[{ value: '', label: 'Select a line item...' }, ...activities.map(a => ({ value: a.id, label: a.label }))]} />
                  )}
                  <Textarea label="Caption (optional)" rows={2} value={caption} onChange={setCaption} placeholder="What is this a photo of? e.g. a concrete test result" />
                </>
              )}

              {destination === 'notice' && (
                <>
                  {!raisingNewNotice ? (
                    <>
                      <Select label="Notice" value={selectedNoticeId} onChange={setSelectedNoticeId} options={[{ value: '', label: 'Select an open notice...' }, ...openNotices.map(n => ({ value: n.id, label: n.label }))]} />
                      <Button variant="secondary" onClick={() => setRaisingNewNotice(true)}>Raise a New Notice Instead</Button>
                    </>
                  ) : (
                    <>
                      <Select label="Notice Type" value={newNoticeType} onChange={setNewNoticeType} options={NOTICE_TYPES} />
                      <Textarea label="Title" rows={2} value={newNoticeTitle} onChange={setNewNoticeTitle} placeholder="Short summary of the issue" />
                      <Button variant="secondary" onClick={() => setRaisingNewNotice(false)}>Pick an Existing Notice Instead</Button>
                    </>
                  )}
                  <Textarea label="Caption (optional)" rows={2} value={caption} onChange={setCaption} placeholder="What is this a photo of?" />
                </>
              )}

              {destination === 'resourcing' && (
                <>
                  {!todaysAllocationId ? (
                    <Alert variant="warning">No Resourcing entries logged for today yet. Log the materials/plant line on the Resourcing page first, then come back and attach this photo - or save it as "Other Site Photo" for now.</Alert>
                  ) : (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                        <button style={{ ...destinationButtonStyle(), borderColor: resourcingKind === 'material' ? colors.accentInk : colors.border, background: resourcingKind === 'material' ? colors.accentSoft : colors.surface }} onClick={() => onSelectResourcingKind('material')}>Materials</button>
                        <button style={{ ...destinationButtonStyle(), borderColor: resourcingKind === 'plant' ? colors.accentInk : colors.border, background: resourcingKind === 'plant' ? colors.accentSoft : colors.surface }} onClick={() => onSelectResourcingKind('plant')}>Plant</button>
                      </div>
                      {resourcingKind === 'material' && (
                        materialLines.length > 0
                          ? <Select label="Materials line" value={selectedResourcingId} onChange={setSelectedResourcingId} options={[{ value: '', label: 'Select a line...' }, ...materialLines.map(m => ({ value: m.id, label: m.label }))]} />
                          : <Alert variant="warning">No materials logged for today yet.</Alert>
                      )}
                      {resourcingKind === 'plant' && (
                        plantLines.length > 0
                          ? <Select label="Plant line" value={selectedResourcingId} onChange={setSelectedResourcingId} options={[{ value: '', label: 'Select a line...' }, ...plantLines.map(p => ({ value: p.id, label: p.label }))]} />
                          : <Alert variant="warning">No plant logged for today yet.</Alert>
                      )}
                      {resourcingKind && selectedResourcingId && (
                        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: colors.textSecondary }}>
                          <input type="checkbox" checked={alsoTagItp} onChange={e => { setAlsoTagItp(e.target.checked); if (e.target.checked) loadItps() }} />
                          Also file this as ITP evidence
                        </label>
                      )}
                      {alsoTagItp && (
                        <>
                          <Select label="ITP" value={selectedItpId} onChange={onSelectItp} options={[{ value: '', label: 'Select an ITP...' }, ...itps.map(i => ({ value: i.id, label: i.label }))]} />
                          {selectedItpId && (
                            <Select label="Line Item / Activity" value={selectedActivityId} onChange={setSelectedActivityId} options={[{ value: '', label: 'Select a line item...' }, ...activities.map(a => ({ value: a.id, label: a.label }))]} />
                          )}
                        </>
                      )}
                    </>
                  )}
                  <Textarea label="What is this? (supplier, item, docket/invoice number)" rows={2} value={caption} onChange={setCaption} placeholder="e.g. Placemakers - 20x reo bar - docket #4821" />
                </>
              )}

              {destination === 'other' && (
                !todaysPrestartId ? (
                  <Alert variant="warning">No pre-start logged for today yet - log one first, then come back and attach this photo.</Alert>
                ) : (
                  <Textarea label="Caption" rows={2} value={caption} onChange={setCaption} placeholder="What is this a photo of?" />
                )
              )}

              {destination && (
                <Button onClick={handleSubmit} disabled={uploading} fullWidth>
                  {uploading ? 'Saving...' : 'Save'}
                </Button>
              )}
            </div>
          </Card>
        )}
      </div>
    </PageShell>
  )
}
