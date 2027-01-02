'use client'

// Site Capture: a single-purpose, camera-first page for someone on site to
// take a photo and immediately file it against the right place, without
// having to navigate the full desktop app on a phone. Four destinations:
//   - ITP Evidence: photo attaches to a specific ITP line item/activity,
//     same as the existing desktop evidence upload (itp_activity_evidence).
//   - Notice: attaches to an EXISTING open notice (RFI/EWN/NCR/CE/etc - CE
//     covers variations). Raising a brand-new notice on the spot is
//     deliberately not offered here - that's a bigger, more deliberate
//     record than a quick site capture should force a decision on.
//   - Safety: attaches to an existing open safety observation, or raises a
//     new one on the spot (category + description + optional location) -
//     that's a much lighter record than a notice, so the friction of
//     creating one here is low and worth keeping for how time-sensitive
//     hazard/near-miss reporting is.
//   - Site Record: anything else worth a timestamped record against the
//     day - optionally tagged as a Materials/Plant delivery docket for
//     filtering later (site_captures, category column). This is
//     deliberately NOT linked to a specific existing Resourcing line: the
//     Resourcing page replaces the whole day's rows on save, so a row
//     inserted here could be silently wiped (or orphaned from its photo)
//     the next time someone saves from the desktop Resourcing page.
//
// After a successful upload, the page resets straight back to "take a
// photo" so repeated use on site is fast.

import { useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { PageShell, PageHeader, Card, Button, Select, Textarea, Alert, colors, getSimpleModeProjectId, setSimpleModeProjectId } from '@/components/ui'
import { queueFailedUpload, flushQueuedUploads, pendingUploadCount } from '@/lib/offlineCaptureQueue'

const SAFETY_CATEGORIES = [
  { value: 'Hazard', label: 'Hazard' },
  { value: 'Near Miss', label: 'Near Miss' },
  { value: 'Unsafe Act', label: 'Unsafe Act' },
  { value: 'Unsafe Condition', label: 'Unsafe Condition' },
  { value: 'Positive Observation', label: 'Positive Observation' },
]

const SITE_RECORD_CATEGORIES = [
  { value: '', label: 'General / other' },
  { value: 'materials', label: 'Materials delivery' },
  { value: 'plant', label: 'Plant delivery' },
]

type Destination = '' | 'itp' | 'notice' | 'safety' | 'site'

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

  // Always resolved once a photo's destination needs it - Site Record is
  // day-scoped via today's pre-start.
  const [prestartChecked, setPrestartChecked] = useState(false)
  const [todaysPrestartId, setTodaysPrestartId] = useState<string | null>(null)

  // ITP evidence
  const [itps, setItps] = useState<Option[]>([])
  const [itpsLoaded, setItpsLoaded] = useState(false)
  const [selectedItpId, setSelectedItpId] = useState('')
  const [activities, setActivities] = useState<Option[]>([])
  const [selectedActivityId, setSelectedActivityId] = useState('')

  // Notice destination (existing only)
  const [openNotices, setOpenNotices] = useState<Option[]>([])
  const [noticesLoaded, setNoticesLoaded] = useState(false)
  const [selectedNoticeId, setSelectedNoticeId] = useState('')

  // Safety destination
  const [openObservations, setOpenObservations] = useState<Option[]>([])
  const [observationsLoaded, setObservationsLoaded] = useState(false)
  const [selectedObservationId, setSelectedObservationId] = useState('')
  const [raisingNewObservation, setRaisingNewObservation] = useState(false)
  const [newObsCategory, setNewObsCategory] = useState('Hazard')
  const [newObsDescription, setNewObsDescription] = useState('')
  const [newObsLocation, setNewObsLocation] = useState('')

  // Site Record destination
  const [siteRecordCategory, setSiteRecordCategory] = useState('')

  const [pendingCount, setPendingCount] = useState(0)

  // Simple Mode: this device can be pinned to always land on this page -
  // see getSimpleModeProjectId in components/ui. Read once on mount
  // (client-only; starts false during server render/hydration).
  const [simpleModeOn, setSimpleModeOn] = useState(false)
  useEffect(() => {
    setSimpleModeOn(getSimpleModeProjectId() === projectId)
  }, [projectId])

  function toggleSimpleMode() {
    if (simpleModeOn) {
      setSimpleModeProjectId(null)
      setSimpleModeOn(false)
    } else {
      setSimpleModeProjectId(projectId)
      setSimpleModeOn(true)
    }
  }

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
    setSelectedNoticeId('')
    setSelectedObservationId('')
    setRaisingNewObservation(false)
    setNewObsCategory('Hazard')
    setNewObsDescription('')
    setNewObsLocation('')
    setSiteRecordCategory('')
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
    if (dest === 'itp') await loadItps()
    if (dest === 'notice' && !noticesLoaded) {
      const { data } = await supabase.from('notices').select('id, notice_number, type, title').eq('project_id', projectId).neq('status', 'closed').order('raised_at', { ascending: false })
      setOpenNotices((data ?? []).map((n: any) => ({ id: n.id, label: `${n.notice_number} (${n.type}) - ${n.title}` })))
      setNoticesLoaded(true)
    }
    if (dest === 'safety' && !observationsLoaded) {
      const { data } = await supabase.from('safety_observations').select('id, observation_number, category, description').eq('project_id', projectId).eq('status', 'open').order('raised_at', { ascending: false })
      setOpenObservations((data ?? []).map((o: any) => ({ id: o.id, label: `${o.observation_number} (${o.category}) - ${o.description ?? ''}` })))
      setObservationsLoaded(true)
    }
    if (dest === 'site') await ensureTodaysPrestart()
  }

  async function onSelectItp(itpId: string) {
    setSelectedItpId(itpId)
    setSelectedActivityId('')
    if (!itpId) { setActivities([]); return }
    const { data } = await supabase.from('itp_activities').select('id, activity_number, description').eq('itp_id', itpId).order('sort_order')
    setActivities((data ?? []).map((a: any) => ({ id: a.id, label: `${a.activity_number} - ${a.description}` })))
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
      if (!selectedNoticeId) { setError('Pick an open notice.'); return }
      setUploading(true)
      const path = `notices/${selectedNoticeId}/${Date.now()}-${photoFile.name}`
      const result = await uploadToStorage(path)
      if (!result.ok) {
        await queueFailedUpload({ kind: 'notice', noticeId: selectedNoticeId, fileName: photoFile.name, caption, file: photoFile })
        await refreshPendingCount()
        setUploading(false)
        setSuccessMessage("No signal - saved on this phone and will upload automatically once you're back in range.")
        resetForNextCapture()
        return
      }
      const { data: inserted, error: insErr } = await supabase.from('notice_evidence')
        .insert({ notice_id: selectedNoticeId, file_name: photoFile.name, file_url: path, uploaded_by: user?.id ?? null })
        .select('id').single()
      if (insErr) { setError(insErr.message); setUploading(false); return }
      if (caption && inserted) await supabase.from('notice_evidence').update({ caption }).eq('id', inserted.id)
      setUploading(false)
      setSuccessMessage('Saved against the notice.')
      resetForNextCapture()
      return
    }

    if (destination === 'safety') {
      setUploading(true)
      let observationId = selectedObservationId
      if (raisingNewObservation) {
        if (!newObsDescription.trim()) { setError('Describe what was observed.'); setUploading(false); return }
        const { data: observationNumber, error: numError } = await supabase.rpc('next_observation_number', { p_project_id: projectId })
        if (numError) { setError(numError.message); setUploading(false); return }
        const { data: observation, error: insError } = await supabase.from('safety_observations').insert({
          project_id: projectId, observation_number: observationNumber, category: newObsCategory,
          description: newObsDescription, location: newObsLocation || null,
          status: 'open', raised_by: user?.id ?? null, raised_by_email: user?.email ?? null,
        }).select('id').single()
        if (insError) { setError(insError.message); setUploading(false); return }
        observationId = observation.id
      }
      if (!observationId) { setError('Pick an existing safety observation or raise a new one.'); setUploading(false); return }
      const path = `safety-observations/${observationId}/${Date.now()}-${photoFile.name}`
      const result = await uploadToStorage(path)
      if (!result.ok) {
        await queueFailedUpload({ kind: 'safety', observationId, fileName: photoFile.name, caption, file: photoFile })
        await refreshPendingCount()
        setUploading(false)
        setSuccessMessage("No signal - saved on this phone and will upload automatically once you're back in range.")
        resetForNextCapture()
        return
      }
      const { error: insErr } = await supabase.from('safety_observation_evidence')
        .insert({ observation_id: observationId, file_name: photoFile.name, file_url: path, uploaded_by: user?.id ?? null })
      if (insErr) { setError(insErr.message); setUploading(false); return }
      setUploading(false)
      setSuccessMessage(raisingNewObservation ? 'New safety observation raised and photo attached.' : 'Saved against the safety observation.')
      resetForNextCapture()
      return
    }

    if (destination === 'site') {
      if (!todaysPrestartId) { setError('No pre-start logged for today yet - create one first, then come back and attach this photo.'); return }
      setUploading(true)
      const path = `prestart/${todaysPrestartId}/${Date.now()}-${photoFile.name}`
      const result = await uploadToStorage(path)
      if (!result.ok) {
        await queueFailedUpload({
          kind: 'site', prestartId: todaysPrestartId, category: siteRecordCategory || null,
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
        category: siteRecordCategory || null,
        file_name: photoFile.name,
        storage_path: path,
        caption: caption || null,
        uploaded_by: user?.id ?? null,
      })
      if (insErr) { setError(insErr.message); setUploading(false); return }
      setUploading(false)
      setSuccessMessage("Saved against today's pre-start.")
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
        <button
          onClick={toggleSimpleMode}
          style={{
            display: 'flex', alignItems: 'center', gap: 6, marginBottom: 14,
            background: 'none', border: 'none', padding: 0, cursor: 'pointer',
            fontSize: 12, fontWeight: 600, color: colors.textMuted, textDecoration: 'underline',
          }}
        >
          {simpleModeOn ? 'Show Full App On This Phone' : 'Keep This Phone On Site Capture Only'}
        </button>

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
                ITP evidence, concrete test photos, safety hazards, delivery dockets, or anything else worth a record on site.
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
                    <button style={destinationButtonStyle()} onClick={() => onSelectDestination('safety')}>Safety</button>
                    <button style={destinationButtonStyle()} onClick={() => onSelectDestination('site')}>Site Record</button>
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
                  <Select label="Notice" value={selectedNoticeId} onChange={setSelectedNoticeId} options={[{ value: '', label: 'Select an open notice...' }, ...openNotices.map(n => ({ value: n.id, label: n.label }))]} />
                  <Textarea label="Caption (optional)" rows={2} value={caption} onChange={setCaption} placeholder="What is this a photo of?" />
                </>
              )}

              {destination === 'safety' && (
                <>
                  {!raisingNewObservation ? (
                    <>
                      <Select label="Safety Observation" value={selectedObservationId} onChange={setSelectedObservationId} options={[{ value: '', label: 'Select an open observation...' }, ...openObservations.map(o => ({ value: o.id, label: o.label }))]} />
                      <Button variant="secondary" onClick={() => setRaisingNewObservation(true)}>Raise a New Observation Instead</Button>
                    </>
                  ) : (
                    <>
                      <Select label="Category" value={newObsCategory} onChange={setNewObsCategory} options={SAFETY_CATEGORIES} />
                      <Textarea label="Description" rows={2} value={newObsDescription} onChange={setNewObsDescription} placeholder="What did you see?" />
                      <Textarea label="Location (optional)" rows={1} value={newObsLocation} onChange={setNewObsLocation} placeholder="Where on site?" />
                      <Button variant="secondary" onClick={() => setRaisingNewObservation(false)}>Pick an Existing Observation Instead</Button>
                    </>
                  )}
                  <Textarea label="Photo caption (optional)" rows={2} value={caption} onChange={setCaption} placeholder="What is this a photo of?" />
                </>
              )}

              {destination === 'site' && (
                !todaysPrestartId ? (
                  <Alert variant="warning">No pre-start logged for today yet - log one first, then come back and attach this photo.</Alert>
                ) : (
                  <>
                    <Select label="Category (optional)" value={siteRecordCategory} onChange={setSiteRecordCategory} options={SITE_RECORD_CATEGORIES} />
                    <Textarea label="Caption" rows={2} value={caption} onChange={setCaption} placeholder="e.g. Placemakers - 20x reo bar - docket #4821" />
                  </>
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
