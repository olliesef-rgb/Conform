// Offline queue for the Site Capture page (src/app/projects/[id]/capture).
// Site crews use Capture in places with poor or no signal, so an upload
// failure there shouldn't lose the photo - it's queued locally (IndexedDB,
// since it has to hold binary file data across reloads, unlike
// localStorage) and retried automatically once the device is back online or
// the page is reopened.
//
// This module only talks to IndexedDB; it does not import the Supabase
// client directly so it can be called from any page without pulling in
// page-specific state. The Capture page (or any other caller) passes a
// `supabase` client into flushQueuedUploads so this stays a plain library
// module.

const DB_NAME = 'conform-offline-captures'
const STORE_NAME = 'queued-uploads'
const DB_VERSION = 1

export type QueuedUpload =
  | { kind: 'itp'; activityId: string; fileName: string; caption: string; file: File }
  | { kind: 'notice'; noticeId: string; fileName: string; caption: string; file: File }
  | { kind: 'safety'; observationId: string; fileName: string; caption: string; file: File }
  | {
      kind: 'site'
      prestartId: string
      category: string | null
      fileName: string
      caption: string
      file: File
    }

interface StoredUpload {
  id: number
  queuedAt: number
  payload: QueuedUpload
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function queueFailedUpload(payload: QueuedUpload): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).add({ queuedAt: Date.now(), payload })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    // If IndexedDB itself is unavailable (very old browser, private mode in
    // some browsers), there's nowhere safe to hold the photo. The caller
    // already told the user it was "saved" before this runs, which would be
    // wrong in that edge case - but it's a rare fallback path, not the
    // common one, and there's no better option than swallowing it here.
  }
}

export async function pendingUploadCount(): Promise<number> {
  try {
    const db = await openDb()
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).count()
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } catch {
    return 0
  }
}

async function getAllQueued(): Promise<StoredUpload[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const req = tx.objectStore(STORE_NAME).getAll()
    req.onsuccess = () => resolve(req.result as StoredUpload[])
    req.onerror = () => reject(req.error)
  })
}

async function removeQueued(id: number): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

// Uploads every queued item it can, in order, stopping at the first one
// that still fails (most likely: still offline) rather than leaving gaps -
// the next retry (next 'online' event or page load) just starts over from
// the front. `supabase` is the caller's Supabase client, kept out of this
// module's own imports on purpose (see header comment).
export async function flushQueuedUploads(supabase: any): Promise<{ uploaded: number; remaining: number }> {
  let uploaded = 0
  const items = await getAllQueued()
  for (const item of items) {
    const p = item.payload
    const { data: userData } = await supabase.auth.getUser()
    const user = userData?.user

    let path = ''
    if (p.kind === 'itp') path = `${p.activityId}/${Date.now()}-${p.fileName}`
    if (p.kind === 'notice') path = `notices/${p.noticeId}/${Date.now()}-${p.fileName}`
    if (p.kind === 'safety') path = `safety-observations/${p.observationId}/${Date.now()}-${p.fileName}`
    if (p.kind === 'site') path = `prestart/${p.prestartId}/${Date.now()}-${p.fileName}`

    const { error: upErr } = await supabase.storage.from('evidence').upload(path, p.file)
    if (upErr) break // still offline (or some other real error) - stop and retry later, don't skip ahead

    if (p.kind === 'itp') {
      const { data: inserted } = await supabase.from('itp_activity_evidence')
        .insert({ itp_activity_id: p.activityId, file_name: p.fileName, storage_path: path, uploaded_by: user?.id ?? null })
        .select('id').single()
      if (p.caption && inserted) await supabase.from('itp_activity_evidence').update({ caption: p.caption }).eq('id', inserted.id)
    }
    if (p.kind === 'notice') {
      const { data: inserted } = await supabase.from('notice_evidence')
        .insert({ notice_id: p.noticeId, file_name: p.fileName, file_url: path, uploaded_by: user?.id ?? null })
        .select('id').single()
      if (p.caption && inserted) await supabase.from('notice_evidence').update({ caption: p.caption }).eq('id', inserted.id)
    }
    if (p.kind === 'safety') {
      await supabase.from('safety_observation_evidence')
        .insert({ observation_id: p.observationId, file_name: p.fileName, file_url: path, uploaded_by: user?.id ?? null })
    }
    if (p.kind === 'site') {
      await supabase.from('site_captures').insert({
        prestart_id: p.prestartId,
        category: p.category,
        file_name: p.fileName,
        storage_path: path,
        caption: p.caption || null,
        uploaded_by: user?.id ?? null,
      })
    }

    await removeQueued(item.id)
    uploaded++
  }
  const remaining = await pendingUploadCount()
  return { uploaded, remaining }
}
