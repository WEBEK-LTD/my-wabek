import axios from 'axios'

/** Sends a file straight to private storage, then asks the server to check it and add it to the customer. */
export async function uploadCustomerFile(contactId: string, file: File, mime: string, onProgress: (pct: number) => void): Promise<void> {
  const { data: start } = await axios.post<{ upload_id: string; upload_url: string }>('/api/crm/files/upload',
    { action: 'start', contact_id: contactId, mime_type: mime, size: file.size })
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', start.upload_url)
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)) }
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(String(xhr.status))))
    xhr.onerror = () => reject(new Error('Network Error'))
    const form = new FormData()
    form.append('cacheControl', '3600')
    form.append('', new Blob([file], { type: mime }))
    xhr.send(form)
  })
  await axios.post('/api/crm/files/upload', { action: 'finish', upload_id: start.upload_id, contact_id: contactId, name: file.name })
}
